import { links } from './links'
import { Mark } from './Mark'
import { ThemeToggle } from './ThemeToggle'

export function Nav() {
  return (
    <header className="landing-nav">
      <a className="landing-wordmark" href="/">
        <Mark />
        Zero
      </a>
      <nav aria-label="Primary" className="landing-nav-links">
        <a href={links.docs}>Docs</a>
        <a href={links.github}>GitHub</a>
        <ThemeToggle />
      </nav>
    </header>
  )
}
