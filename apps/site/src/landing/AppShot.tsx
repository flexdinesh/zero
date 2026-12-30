import './app-shot.css'

const description =
  'Zero reviewing the branch agent/session-expiry. Under line 7 of session.ts, a comment asks to read the time from the clock, and the agent replies that it is fixed in fc0263a.'

// The real app on a sample repository (decision 0213). The page holds both
// themes and `app-shot.css` shows the current one; a browser never fetches a
// lazy image that is not displayed.
export function AppShot() {
  return (
    <>
      {(['light', 'dark'] satisfies Array<'light' | 'dark'>).map((theme) => (
        <picture key={theme} className="app-shot" data-theme={theme}>
          <source media="(max-width: 600px)" srcSet={`/app/review-phone-${theme}.webp`} width={1170} height={1860} />
          <img src={`/app/review-${theme}.webp`} width={2480} height={1520} alt={description} loading="lazy" />
        </picture>
      ))}
    </>
  )
}
