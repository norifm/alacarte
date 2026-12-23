import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import './styles/global.css'
import { i18nReady } from './i18n'

import App from './App'
import { startSeasons } from './lib/seasons'

startSeasons()

void i18nReady
  .catch(() => {})
  .then(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </React.StrictMode>,
    )
  })
