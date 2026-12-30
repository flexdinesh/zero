import { links } from './links'

export function Footer() {
  return (
    <footer className="landing-footer">
      <span>Zero, MIT License</span>
      <nav aria-label="Footer" className="landing-footer-links">
        <a href={links.docs}>Docs</a>
        <a href={links.github}>GitHub</a>
        <a href={links.license}>License</a>
      </nav>
    </footer>
  )
}
