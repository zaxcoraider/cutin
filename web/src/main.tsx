import '@fontsource-variable/bricolage-grotesque/index.css';
import '@fontsource-variable/instrument-sans/index.css';
import './style.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { Demo } from './demo.js';
import { Home } from './home.js';
import { Proof } from './proof.js';

const root = document.getElementById('root');
if (!root) throw new Error('No root');
const page = { home: <Home />, demo: <Demo />, proof: <Proof /> }[root.dataset.page ?? 'home'];
createRoot(root).render(<StrictMode>{page}</StrictMode>);
