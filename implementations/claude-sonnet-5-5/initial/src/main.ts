import '@fontsource/rubik/latin-400.css';
import '@fontsource/rubik/cyrillic-400.css';
import '@fontsource/rubik/latin-500.css';
import '@fontsource/rubik/cyrillic-500.css';
import '@fontsource/russo-one/latin-400.css';
import '@fontsource/russo-one/cyrillic-400.css';
import './style.css';
import { App } from './ui/app.ts';

(window as unknown as { __rtsApp: App }).__rtsApp = new App();
