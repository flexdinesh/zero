# 0212: Validation runs on the host's architecture

- Status: Accepted
- Date: 2026-12-21
- Amends: [0110](0110-compose-validation-runner.md) (images built for
  `linux/amd64` only)

## Context

Validation images were built and run for `linux/amd64`, the platform the
tooling was written on. On an Apple Silicon Mac, Docker emulates amd64 through
qemu or Rosetta. Under both, Go crashed in `go mod download` (heap check
failures, segfaults), pnpm aborted on a libuv epoll assertion, parallel
groups ran small VMs out of memory, and timing tests ran about ten times
slower. Tuning the emulator does not fix it.

## Decision

- Container groups build and run for the host's own architecture:
  `linux/amd64` on amd64 hosts, `linux/arm64` on arm64 hosts. Any other host
  architecture fails before building. `containerPlatform` in
  `tools/validate/snapshot.go` decides it.
- Every input manifest records the platform it ran on, and the policy is
  `zero-validation-v5-suites-host-and-native-linux-compose`, so amd64 and
  arm64 results are separate evidence and v4 receipts no longer certify.
- The Dockerfile pins Debian by the multi-arch index of `bookworm-20261027-slim`,
  whose amd64 image is the one pinned before, so amd64 builds are unchanged; a
  newer base would not install against the apt snapshot. mise and the desktop's Go 1.27.3 are chosen by `TARGETARCH`, each
  with its own checksum. `mise.lock` already covers linux-x64 and linux-arm64.

## Consequences

- An Apple Silicon Mac validates natively; an amd64 host builds what it built
  before.
- A result certified on one architecture does not cover the other.

## Rejected

- A newer qemu or Rosetta in the VM: Go still crashed, and timing tests
  stayed emulation-slow.
