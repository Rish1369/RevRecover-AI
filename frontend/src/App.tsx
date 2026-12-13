import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import SimulateFailureModal from './components/SimulateFailureModal'
import { MerchantProvider } from './context/MerchantContext'
import AuditPage from './pages/Audit'
import CaseDetail from './pages/CaseDetail'
import Cases from './pages/Cases'
import Checkout from './pages/Checkout'
import Dashboard from './pages/Dashboard'
import Policies from './pages/Policies'
import Skills from './pages/Skills'
import VoiceAgent from './pages/VoiceAgent'
import './index.css'

export default function App() {
  return (
    <BrowserRouter>
      <MerchantProvider>
        <div className="app-layout">
          <Sidebar />
          <main id="main" className="main-content">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/cases" element={<Cases />} />
              <Route path="/cases/:caseId" element={<CaseDetail />} />
              <Route path="/voice-agent" element={<VoiceAgent />} />
              <Route path="/skills" element={<Skills />} />
              <Route path="/policies" element={<Policies />} />
              <Route path="/audit" element={<AuditPage />} />
              <Route path="/checkout" element={<Checkout />} />
            </Routes>
          </main>
          <SimulateFailureModal />
        </div>
      </MerchantProvider>
    </BrowserRouter>
  )
}
