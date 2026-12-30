#!/usr/bin/env bash
# Print a release run's outcome, commit, and commit message as Markdown.
# release.yml appends it to the run's summary page.
set -euo pipefail

: "${TAG:?}" "${GITHUB_SHA:?}" "${GITHUB_SERVER_URL:?}" "${GITHUB_REPOSITORY:?}"
repository="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY"
release="[$TAG]($repository/releases/tag/$TAG)"

if [[ "${ALREADY_PUBLISHED:-}" == true ]]; then
  heading="Nothing new released"
  detail="This commit is already released as $release."
elif [[ "${PUBLISH_RESULT:-}" != success ]]; then
  heading="$TAG was not released"
  detail="A build or publish job did not succeed."
elif [[ "${IMAGE_RESULT:-}" != success ]]; then
  heading="Released $TAG without its container image"
  detail="$release is published, but pushing its container image did not succeed."
else
  heading="Released $TAG"
  detail="$release and its container image are published."
fi

message=$(git log -1 --format=%B "$GITHUB_SHA")
printf '## %s\n\n%s\n\n' "$heading" "$detail"
# shellcheck disable=SC2016 # Markdown code span
printf '**Commit:** [`%s`](%s/commit/%s)\n\n' "$GITHUB_SHA" "$repository" "$GITHUB_SHA"
# An indented code block keeps any Markdown in the message literal.
printf '**Commit message:**\n\n'
printf '    %s\n' "${message//$'\n'/$'\n'    }"
