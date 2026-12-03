using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Automation;

// Built with /target:winexe. Inspect only a Chrome document already open on the production site.
internal static class WindowsPageRecovery {
    const string Origin = "https://veil-of-ignorance-ten.vercel.app";
    static readonly TreeScope Within = TreeScope.Descendants;

    static bool IsSite(string value) {
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.Scheme == "https" &&
            uri.Host == "veil-of-ignorance-ten.vercel.app" && uri.IsDefaultPort && uri.UserInfo.Length == 0;
    }

    static string Address(AutomationElement document) {
        object value;
        return document.TryGetCurrentPattern(ValuePattern.Pattern, out value) ? ((ValuePattern)value).Current.Value : null;
    }

    static AutomationElement Named(AutomationElement parent, string name, ControlType type) {
        return parent.FindFirst(Within, new AndCondition(new PropertyCondition(AutomationElement.NameProperty, name),
            new PropertyCondition(AutomationElement.ControlTypeProperty, type)));
    }

    static bool SameDocument(AutomationElement item, AutomationElement document) {
        for (var node = item; node != null; node = TreeWalker.ControlViewWalker.GetParent(node))
            if (node.Current.ControlType == ControlType.Document) return Automation.Compare(node, document);
        return false;
    }

    static AutomationElement RepairButton(AutomationElement doc, out bool legacy) {
        legacy = false;
        var heading = Named(doc, "页面所需资源未能加载", ControlType.Text);
        if (heading == null || !SameDocument(heading, doc)) return null;
        var detail = Named(doc, "已有交易数据不会被清空。", ControlType.Text);
        if (detail == null || !SameDocument(detail, doc)) return null;
        var button = Named(doc, "重试页面资源", ControlType.Button);
        if (button == null) { legacy = true; button = Named(doc, "重新加载页面", ControlType.Button); }
        return button != null && button.Current.IsEnabled && SameDocument(button, doc) ? button : null;
    }

    static HttpWebResponse Fetch(string path, string method) {
        var req = (HttpWebRequest)WebRequest.Create(Origin + path);
        req.Method = method;
        req.Timeout = req.ReadWriteTimeout = 6000;
        req.AllowAutoRedirect = false;
        req.Headers[HttpRequestHeader.CacheControl] = "no-cache";
        return (HttpWebResponse)req.GetResponse();
    }

    static bool ShellAvailable() {
        using (var html = Fetch("/", "GET")) {
            if (html.StatusCode != HttpStatusCode.OK || !html.ContentType.StartsWith("text/html", StringComparison.OrdinalIgnoreCase)) return false;
            using (var reader = new StreamReader(html.GetResponseStream())) {
                var match = Regex.Match(reader.ReadToEnd(), @"<script\b(?=[^>]*\btype=[""']module[""'])[^>]*\bsrc=[""'](/assets/[\w-]+\.js)[""']", RegexOptions.IgnoreCase);
                if (!match.Success) return false;
                using (var js = Fetch(match.Groups[1].Value,"HEAD"))
                    return js.StatusCode == HttpStatusCode.OK && Regex.IsMatch(js.ContentType, "javascript|ecmascript", RegexOptions.IgnoreCase);
            }
        }
    }

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr window);

    // Chrome's accessibility provider may move focus when invoking a control.
    // Hidden tabs and minimized/unfocused windows recover through their own page timer.
    static bool InForeground(AutomationElement window) {
        var hwnd = new IntPtr(window.Current.NativeWindowHandle);
        return hwnd != IntPtr.Zero && hwnd == GetForegroundWindow() && !IsIconic(hwnd);
    }
    static int inspected, faults;
    static bool Check(AutomationElement window, bool dryRun) {
        using (var proc = Process.GetProcessById(window.Current.ProcessId))
            if (!String.Equals(proc.ProcessName, "chrome", StringComparison.OrdinalIgnoreCase)) return false;
        if (!dryRun && !InForeground(window)) return false;
        var doc = window.FindFirst(Within, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        if (doc == null) return false;
        string url = Address(doc);
        if (!IsSite(url)) return false;
        inspected++;
        bool legacy;
        var button = RepairButton(doc, out legacy);
        if (button == null) return false;
        faults++;
        if (dryRun || !InForeground(window)) return false;
        if (legacy) {
            // Only the initial-script fallback proves the page has not mounted any trading work.
            // Older route error buttons reload immediately and cannot check their trading provider.
            var startup = Named(doc, "每 5 分钟自动检查并重试。", ControlType.Text) ??
                Named(doc, "每 20 分钟自动检查并重试。", ControlType.Text);
            if (startup == null || !SameDocument(startup, doc) || !ShellAvailable()) return false;
        }
        bool latestLegacy;
        var current = RepairButton(doc, out latestLegacy);
        object invoke;
        var selected = window.FindFirst(Within, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        if (selected == null || !Automation.Compare(selected,doc) || current == null || !Automation.Compare(button,current) || Address(doc) != url ||
            !current.TryGetCurrentPattern(InvokePattern.Pattern, out invoke)) return false;
        if (!InForeground(window)) return false;
        ((InvokePattern)invoke).Invoke();
        return true;
    }

    [MTAThread]
    static int Main(string[] args) {
        try {
            if (args.Length > 1 || args.Length == 1 && args[0] != "--inspect") return 2;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var windows = AutomationElement.RootElement.FindAll(TreeScope.Children,
                new PropertyCondition(AutomationElement.ClassNameProperty,"Chrome_WidgetWin_1"));
            int repaired = 0;
            foreach (AutomationElement window in windows) {
                try { if (Check(window,args.Length > 0)) repaired++; }
                catch (ElementNotAvailableException) { }
                catch (ArgumentException) { } // A browser process exited during enumeration.
                catch (WebException) { } // Offline. Leave the error page intact until the next tick.
            }
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, args.Length == 0 ? "last-check.txt" : "last-inspection.txt"),
                String.Format("{0:o} documents={1} faults={2} repairRequests={3}", DateTimeOffset.Now, inspected, faults, repaired));
            return 0;
        } catch { return 1; }
    }
}
