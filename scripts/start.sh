#!/bin/sh
# Container start: bring the database up to date, create the first owner if asked, then serve.
set -e
pnpm db:migrate
pnpm bootstrap
if [ "$DEMO_DATA" = "1" ]; then
  pnpm db:seed
  pnpm demo:user
fi
exec pnpm start
