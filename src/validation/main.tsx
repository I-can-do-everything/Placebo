import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../fonts';
import '../index.css';
import Validation from './Validation';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Validation />
  </StrictMode>,
);
