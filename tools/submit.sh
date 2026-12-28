#!/usr/bin/env bash
# 点検の結果を出す。watch.yml の apply から、tools/apply.ts の後に呼ぶ。
# 使い方: RUN_URL=記録の場所 submit.sh 点検の出力先
set -euo pipefail
submission=$1/submit.json

# 同じ題の issue が開いていれば、もう 1 つは作らない
opened=$(gh issue list --state open --limit 200 --json title --jq '.[].title')
while read -r issue; do
  title=$(jq -r .title <<<"$issue")
  if ! grep -Fxq -- "$title" <<<"$opened"; then
    gh issue create --title "$title" --body "$(jq -r .body <<<"$issue")"$'\n\n'"点検の記録: $RUN_URL"
  fi
done < <(jq -c '.issues[]' "$submission")

git add -A data reports README.md package.json
if git diff --cached --quiet; then
  echo '変わったものはない'
  exit 0
fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'

if git diff --cached --quiet -- data; then
  git commit -m '見つかる割合を測り直す'
  git push
  exit 0
fi
title='模様の型か、C2PA の発行元のリストを新しくする'
git switch -C watch
git commit -m "$title"
git push --force origin watch # 前の回の PR が残っていれば、今回の結果に置き換える
if [ "$(gh pr list --head watch --state open --json number --jq length)" = 0 ]; then
  gh pr create --head watch --title "$title" --body "$(jq -r .pr "$submission")"
else
  gh pr edit watch --title "$title" --body "$(jq -r .pr "$submission")"
fi
