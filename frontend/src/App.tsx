import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import Home from './pages/Home'
import SceneDetail from './pages/SceneDetail'
import SceneViewer from './pages/SceneViewer'

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/scenes/:id" element={<SceneDetail />} />
        <Route path="/scenes/:id/viewer" element={<SceneViewer />} />
      </Routes>
    </Router>
  )
}

export default App
