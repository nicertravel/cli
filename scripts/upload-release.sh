#!/usr/bin/env bash
set -euo pipefail
if [[ "$GITHUB_REF_NAME" == dev ]]; then
  host=cli.dev.nicer.travel prefix=beta pointer=beta.json
else
  host=cli.nicer.travel prefix=v pointer=latest.json
fi
bucket="clidownloads.$host"
for file in release/*; do
  key="$prefix/$VERSION/${file##*/}"
  digest=$(sha256sum "$file" | cut -d' ' -f1)
  if ! aws s3api put-object --bucket "$bucket" --key "$key" --body "$file" \
    --if-none-match '*' --metadata "sha256=$digest" --cache-control 'public,max-age=31536000,immutable' > /dev/null; then
    actual=$(aws s3api head-object --bucket "$bucket" --key "$key" --query Metadata.sha256 --output text)
    [[ "$actual" == "$digest" ]]
  fi
done
head_sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/$GITHUB_REF_NAME" --jq .object.sha)
[[ "$head_sha" == "$GITHUB_SHA" ]] || exit 0
jq -n --arg version "$VERSION" --arg sha "$GITHUB_SHA" --arg prefix "$prefix/$VERSION" \
  '{version:$version,commit:$sha,prefix:$prefix}' > "$RUNNER_TEMP/pointer.json"
# The root installer embeds its release path so it only needs curl and a checksum utility.

aws s3 cp release/install.sh "s3://$bucket/install.sh" --content-type text/plain --cache-control no-cache
aws s3 cp "$RUNNER_TEMP/pointer.json" "s3://$bucket/$pointer" --content-type application/json --cache-control no-cache
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION" --paths '/' '/install.sh' "/$pointer" --query Invalidation.Id --output text
