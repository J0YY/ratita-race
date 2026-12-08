import { App } from './ui/app';

const root = document.getElementById('app')!;
new App(root);

if (import.meta.env.DEV) void import('./dev/harness');
