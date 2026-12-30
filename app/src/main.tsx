import { render } from 'preact';
import { App } from './App';
import { startBackgroundSync } from './store';
import { installGlobalErrorLog } from './errlog';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './styles.css';

installGlobalErrorLog();
render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
  document.getElementById('app')!,
);
startBackgroundSync();
