import type { ReactNode } from 'react'
import { AppShot } from './AppShot'
import { Footer } from './Footer'
import { Install } from './Install'
import { links } from './links'
import { Nav } from './Nav'
import { Speed } from './Speed'
import './landing.css'

function Feature({ title, tag, href, link, children }: {
  title: string
  tag?: string
  href: string
  link: string
  children: ReactNode
}) {
  return (
    <section className="landing-feature">
      <h2>
        {title}
        {tag !== undefined && <span className="landing-tag">{tag}</span>}
      </h2>
      <p>{children}</p>
      <a className="landing-link" href={href}>
        {link}
      </a>
    </section>
  )
}

export function Landing() {
  return (
    <div className="landing">
      <a className="landing-skip" href="#landing-main">
        Skip to content
      </a>
      <Nav />
      <div id="landing-main">
        <div className="landing-hero">
          <h1>The code viewer for the agentic era.</h1>
          <p>
            Read what your agents changed, comment on the line or the page, and get the fix back in the same place.
          </p>
          <Install />
          <p className="landing-hero-note">
            For macOS and Linux. <a href={links.quickStart}>CLI only and other options</a>
          </p>
        </div>

        <AppShot />

        <Speed />

        <div className="landing-features">
          <Feature title="Every worktree, one window" href={links.review} link="Review changes">
            Switch between your agents' worktrees and read each one's work, committed or not, as a single diff that
            updates while they type.
          </Feature>
          <Feature title="Comment on a line" href={links.codeFeedback} link="Comment on code">
            Your agent reads the thread, changes the code, and replies beside it. The thread follows the line as the
            file changes.
          </Feature>
          <Feature title="Comment on the page" tag="Experimental" href={links.browserFeedback} link="Comment on a web page">
            Point at an element in the built-in browser, on localhost or a live domain. Your agent gets the screenshot
            and the selector.
          </Feature>
          <Feature title="Let the agent explain" href={links.walkthroughs} link="Walkthroughs">
            Your agent publishes a walkthrough of its change. Each step opens the lines it's about.
          </Feature>
          <Feature title="CLI and MCP for agents" href={links.agents} link="Connect your agent">
            Any agent that runs a command or speaks MCP can read your comments, reply, and publish a walkthrough.
          </Feature>
          <Feature title="Remote machines and containers" href={links.remote} link="Work remotely">
            The code and the agent stay where they run. The window opens on your laptop.
          </Feature>
        </div>
      </div>
      <Footer />
    </div>
  )
}
