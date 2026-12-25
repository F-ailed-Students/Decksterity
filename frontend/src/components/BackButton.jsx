import { ArrowLeft } from 'lucide-react'

export default function BackButton({ label, onClick, disabled = false }) {
  return (
    <button type="button" className="btn-back" onClick={onClick} disabled={disabled}>
      <ArrowLeft size={16} />
      {label}
    </button>
  )
}
