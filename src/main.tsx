import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import 'highlight.js/styles/github.css'
import './ui/styles.css'
import { App } from './ui/App'

createRoot(document.getElementById('root')!).render(<App />)
