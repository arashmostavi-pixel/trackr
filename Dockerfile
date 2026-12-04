# One image for the web app, migrations and the nightly job.
FROM node:22-slim
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
EXPOSE 3000
CMD ["sh", "scripts/start.sh"]
