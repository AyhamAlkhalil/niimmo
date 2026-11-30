import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { Fehlergrenze } from './components/Fehlergrenze'
import './index.css'

// Außen um alles, auch um die Provider: Ein Renderfehler gab bis zum 30.11.2026 eine weiße Seite (Abnahmeprüfung)
createRoot(document.getElementById("root")!).render(
  <Fehlergrenze>
    <App />
  </Fehlergrenze>
);
