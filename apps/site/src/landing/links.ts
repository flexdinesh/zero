export const links = {
  docs: '/docs',
  getStarted: '/docs/getting-started',
  explorer: '/docs/explorer',
  sourceControl: '/docs/explorer#source-control',
  walkthroughs: '/docs/walkthroughs',
  feedback: '/docs/feedback',
  remote: '/docs/remote',
  desktop: '/docs/getting-started#desktop-app',
  github: 'https://github.com/flexdinesh/zero',
  agentSkill: 'https://github.com/flexdinesh/zero/blob/main/skills/zero-walkthrough/SKILL.md',
  license: 'https://github.com/flexdinesh/zero/blob/main/LICENSE',
}

export type InstallMethod = { id: string; label: string; command: string }

export const installMethods: InstallMethod[] = [
  {
    id: 'desktop-cli',
    label: 'Desktop + CLI',
    command: 'curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh',
  },
  {
    id: 'cli',
    label: 'CLI only',
    command: 'curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh -s -- --cli-only',
  },
]
