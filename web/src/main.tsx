import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import settings from '../dezent.config';
import { configure } from './lib/config';
import { client } from './lib/data';
import { applyTheme } from './lib/theme';
import { keyOf, Shared } from './parts/shared';
import { router } from './router';
import './style.css';

configure(settings);
applyTheme();
document.title = settings.name;
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>{keyOf() ? <Shared /> : <RouterProvider router={router} />}</QueryClientProvider>,
);
