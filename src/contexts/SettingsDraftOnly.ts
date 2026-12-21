import {createContext} from 'react';

// 未完成账号核对的表单只允许内存编辑，子组件也不可补写存储。
export const SettingsDraftOnly = createContext(false);
