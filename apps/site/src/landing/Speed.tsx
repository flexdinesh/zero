import { links } from './links'

// `zero bench` on an Apple M5, medians of 10 launches (decision 0214).
// /docs/limits#speed publishes the same figures: change both together.
const measures = [
  { title: 'Launch to first response', unit: 'ms', small: 6, large: 6 },
  { title: 'Server memory', unit: 'MB', small: 27, large: 44 },
]
const files = { small: '1,687 files', large: '15,725 files' }
const sizes = ['small', 'large'] satisfies Array<'small' | 'large'>

const output = [
  ['first response', '6.0 ms'],
  ['file tree', '202 ms'],
  ['uncommitted changes', '251 ms'],
  ['server memory', '44 MB'],
]

export function Speed() {
  return (
    <section className="landing-speed">
      <div className="landing-speed-row">
        <h2>Nine times the files. The same 6 ms start.</h2>
        <p>
          It's fast because it does less. Your agent writes the code, so Zero has no extensions, autocomplete,
          debugger, or terminal to load. It <a href={links.explore}>opens code</a>, shows diffs, and sends your
          comments to the agent. One Go binary, a 9 MB download, no Electron.
        </p>
      </div>

      <div className="landing-speed-row landing-speed-proof">
        <div>
          {measures.map((measure) => (
            <div key={measure.title} className="landing-bars">
              <h3>{measure.title}</h3>
              <dl>
                {sizes.map((size) => (
                  <div key={size}>
                    <dt>{files[size]}</dt>
                    <dd>
                      <span
                        className="landing-bar"
                        // The longest bar leaves room for its value.
                        style={{ inlineSize: `calc((100% - 4.25rem) * ${measure[size] / measure.large})` }}
                        aria-hidden="true"
                      />
                      {measure[size]} {measure.unit}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <div>
          <h3>Measure your own repository</h3>
          <pre tabIndex={0} aria-label="Output of zero bench on Go's repository">
            <code>
              <span>$ </span>zero bench ~/code/go{'\n'}
              <span>{`  ${files.large}\n\n`}</span>
              {output.map(([name = '', value = '']) => (
                <span key={name}>
                  {`  ${name.padEnd(19)}`}
                  <b>{value.padStart(10)}</b>
                  {'\n'}
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>

      <p className="landing-note">
        Two repositories, Zero's and Go's, on an Apple M5. Memory is the server's; the window adds its own.{' '}
        <a href={links.speed}>How it was measured</a>
      </p>
    </section>
  )
}
