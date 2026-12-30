import { createContext, useContext, type ReactNode } from "react"

const ViewOnlyContext = createContext(false)

// ViewOnlyProvider tells every surface that the server shares files without
// authentication (decision 0218): it refuses every write, so controls that
// need one are not shown.
export function ViewOnlyProvider({ children, viewOnly }: { children: ReactNode; viewOnly: boolean }) {
  return <ViewOnlyContext.Provider value={viewOnly}>{children}</ViewOnlyContext.Provider>
}

// useViewOnly is the nearest ViewOnlyProvider's answer.
export function useViewOnly(): boolean {
  return useContext(ViewOnlyContext)
}
