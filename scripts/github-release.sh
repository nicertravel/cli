#!/usr/bin/env bash
set -euo pipefail
tag="v$VERSION"
head_sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/$GITHUB_REF_NAME" --jq .object.sha)
if [[ "$head_sha" != "$GITHUB_SHA" ]]; then
  echo "A newer commit owns the channel."
  echo 'current=false' >> "$GITHUB_OUTPUT"
  exit 0
fi
echo 'current=true' >> "$GITHUB_OUTPUT"
if gh release view "$tag" --json isDraft --jq '.isDraft' > "$RUNNER_TEMP/release-state"; then
  if [[ "$(cat "$RUNNER_TEMP/release-state")" == false ]]; then
    tag_sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$tag" --jq .object.sha)
    [[ "$tag_sha" == "$GITHUB_SHA" ]]
    mkdir "$RUNNER_TEMP/published"
    gh release download "$tag" --dir "$RUNNER_TEMP/published"
    (cd "$RUNNER_TEMP/published" && sha256sum -c SHA256SUMS)
    mv release "$RUNNER_TEMP/local-build"
    mv "$RUNNER_TEMP/published" release
    exit 0
  fi
  [[ "$(gh release view "$tag" --json targetCommitish --jq .targetCommitish)" == "$GITHUB_SHA" ]]
else
  flags=()
  if [[ "$CHANNEL" == beta ]]; then flags+=(--prerelease --latest=false); fi
  gh release create "$tag" --draft --target "$GITHUB_SHA" --title "$tag"     --notes "Built from $GITHUB_SHA." "${flags[@]}"
fi
(cd release && sha256sum ./* > SHA256SUMS)
gh release upload "$tag" release/* --clobber
gh release edit "$tag" --draft=false
