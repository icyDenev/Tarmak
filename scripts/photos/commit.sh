set -e
find scripts/photos/out/img -name '*.jpg' -newer /tmp/last -print0 | xargs -0 -r mogrify -resize '800x800>' -quality 72
touch /tmp/last
git add scripts/photos/out
git commit -qm 'Study photos of Midtown Manhattan from Wikimedia Commons (temporary)' || exit 0
git pull -q --rebase
git push -q
