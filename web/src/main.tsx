import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/wght-italic.css';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './reader.css';
import App from './App';
import Bookshelf from './Bookshelf';
import SettingsPage from './SettingsPage';
import { AppearanceProvider } from './appearance';

const reader = /^\/read\/([a-z0-9-]+)\/?$/.exec(window.location.pathname);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppearanceProvider>
      {reader ? <App bookId={reader[1]} /> : /^\/settings\/?$/.test(window.location.pathname) ? <SettingsPage /> : <Bookshelf />}
    </AppearanceProvider>
  </React.StrictMode>,
);
