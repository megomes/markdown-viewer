/**
 * A página do anotador de vídeos (annotate.html). Protótipo só de
 * desenvolvimento: quem serve o vault e o Claude é o `npm run dev` do desktop.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { provideFileSystem } from '~/platform'
import { vaultPeloServidor } from './api'
import { Annotator } from './Annotator'
import '~/ui/styles.css'
import '~/ui/design-system.css'
import './annotator.css'

provideFileSystem(vaultPeloServidor())

const escuro = window.matchMedia('(prefers-color-scheme: dark)')
const tema = () => (document.documentElement.dataset.theme = escuro.matches ? 'dark' : 'light')
tema()
escuro.addEventListener('change', tema)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Annotator />
  </StrictMode>,
)
