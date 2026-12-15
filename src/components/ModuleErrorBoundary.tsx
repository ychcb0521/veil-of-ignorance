import { Component, type ErrorInfo, type ReactNode } from 'react';
import { CircleAlert, RotateCcw } from 'lucide-react';
import { retryFailedRoutes } from '@/lib/retryableRoute';
import { needsSiteVerification, recoverFailedDocument, watchPageFailure } from '@/lib/pageRecovery';
import { BUILD_STAMP } from '@/lib/buildStamp';
import { describeRenderFailure, recordRenderFailure, type RenderFailure, type RenderFailureRecord } from '@/lib/renderFailure';

interface Props {
  children: ReactNode;
  label: string;
  page?: boolean;
  /** Only use when the task hooks live above this boundary. */
  backgroundTasks?: boolean;
  /** Only the local view remounts. Automatic recovery and document reload still honor all guards. */
  manualViewRepair?: boolean;
}
interface State { failure: RenderFailure | null; record: RenderFailureRecord | null; verification: boolean }

/** Recover the display without remounting task owners, reloading the page or clearing saved data. */
export class ModuleErrorBoundary extends Component<Props, State> {
  state: State = { failure: null, record: null, verification: false };
  private watch?: ReturnType<typeof watchPageFailure>;
  private attemptedResourceAt = 0;
  private recoveringVerification = false;
  private mounted = true;
  componentDidMount() { this.mounted = true; }
  componentWillUnmount() { this.mounted = false; this.watch?.stop(); }
  private repair = async () => {
    const failure = this.state.failure;
    if (!failure || !this.mounted) return;
    if (this.state.verification) {
      if (await needsSiteVerification(failure.message) || !this.mounted || this.state.failure !== failure) return;
    }
    this.recoveringVerification ||= this.state.verification;
    this.watch?.stop();
    this.watch = undefined;
    this.attemptedResourceAt = this.props.page && failure.kind === 'resource' ? Date.now() : 0;
    if (failure.kind === 'resource') retryFailedRoutes();
    this.setState({failure:null,record:null,verification:false});
  };
  static getDerivedStateFromError(error: unknown): Partial<State> { return { failure: describeRenderFailure(error), record: null }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    this.watch ??= watchPageFailure(this.repair);
    const failure = this.state.failure;
    if (failure?.kind === 'resource') {
      const repeated = this.attemptedResourceAt > 0 && Date.now() - this.attemptedResourceAt < 60_000;
      this.attemptedResourceAt = 0;
      void needsSiteVerification(failure.message).then(required => {
        if (!this.mounted || this.state.failure !== failure) return;
        if (required) this.setState({verification:true});
        else if (repeated && !this.recoveringVerification) void recoverFailedDocument(() => this.mounted && this.state.failure === failure);
      });
    }
    this.setState({ record: recordRenderFailure(this.props.label, error, info.componentStack ?? '') });
  }
  render() {
    const { failure, record, verification } = this.state;
    if (!failure) return this.props.children;
    const { label, page, backgroundTasks } = this.props, resource = failure.kind === 'resource';
    return <div role="alert" data-testid="module-render-error" className={page ? 'flex min-h-[40vh] items-center justify-center p-4' : 'm-3 rounded-lg border border-border/60 bg-muted/20 p-4'}>
      <div className="max-w-xl space-y-3 text-xs">
        <div className="flex items-start gap-2.5"><CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary"/><div className="space-y-1">
          <p className="font-medium text-foreground">{verification ? '本站需要浏览器验证' : resource ? '页面所需资源未能加载' : `${label}显示暂时异常`}</p>
          <p className="leading-relaxed text-muted-foreground">{page ? '已有交易数据不会被清空。' : backgroundTasks ? '已启动的后台任务继续运行，已完成结果会继续保留。' : '已有数据保留，可单独恢复此模块。'}</p>
        </div></div>
        {verification && <div className="space-y-2"><p>请在新标签页完成验证，再回到这里重试。</p>
          <a href="/site-access.html" target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">打开站点验证</a>
        </div>}
        <button type="button" className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent" onClick={resource && !page ? () => window.location.reload() : this.props.manualViewRepair && backgroundTasks && !page && !resource ? this.repair : () => this.watch?.request()}>
          <RotateCcw aria-hidden className="h-3 w-3"/>{resource ? (page ? '重试页面资源' : '重新加载页面') : page ? '恢复页面显示' : `恢复${label}显示`}
        </button>
        {resource && page && this.recoveringVerification && !verification && <button type="button" className="ml-3 underline" onClick={() => window.location.reload()}>手动刷新页面</button>}
        <p className="text-[11px] text-muted-foreground">每 5 分钟自动检查并重试，重新联网时也会重试。</p>
        {resource && backgroundTasks && <p className="text-[11px] text-muted-foreground">重新加载会中断本页当前计算，已保存结果会保留。</p>}
        <details className="text-[11px] text-muted-foreground"><summary className="cursor-pointer hover:text-foreground">查看异常详情</summary><div className="mt-2 space-y-1">
          <p>{BUILD_STAMP}{record ? ` · ${record.id}` : ''}</p>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-2 font-mono">{failure.message}</pre>
        </div></details>
      </div>
    </div>;
  }
}
