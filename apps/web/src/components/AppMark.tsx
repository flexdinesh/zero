import { installIdentity } from "../lib/desktop-bridge.ts"
import { BrandMark, type BrandMarkProps } from "./ui/brand-mark.tsx"

// AppMark is the mark of the install on screen: Zero Dev's is always its lime
// tile, so the two are never mistaken for each other (decision 0225).
export function AppMark(props: BrandMarkProps) {
  return <BrandMark {...props} tone={installIdentity() === "zero-dev" ? "dev" : props.tone} />
}
