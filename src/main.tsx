// Order matters: of two files that cover a character, the later one is used first.
import '@fontsource/fira-sans/latin-ext-400.css';
import '@fontsource/fira-sans/latin-400.css';
import '@fontsource/fira-sans/latin-ext-500.css';
import '@fontsource/fira-sans/latin-500.css';
import '@fontsource/fira-sans/latin-ext-600.css';
import '@fontsource/fira-sans/latin-600.css';
import './styles/tokens.css';
import './styles/app.css';
import { render } from 'preact';
import { readReturn } from './account/return';
import { initArticleColors } from './articleColors';
import { initLocale } from './i18n/strings';
import './pwa';
import { initTheme } from './theme';
import { App } from './ui/App';
import { initDialogFocus } from './ui/components/Modal';

readReturn();
initLocale();
initTheme();
initArticleColors();
initDialogFocus();
render(<App />, document.getElementById('app')!);
