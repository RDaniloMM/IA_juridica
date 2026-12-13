FROM oven/bun:1-alpine AS builder

WORKDIR /app

COPY package.json ./
COPY frontend/package.json frontend/bun.lock ./frontend/

RUN bun install --cwd frontend --frozen-lockfile

COPY frontend ./frontend
RUN bun run --cwd frontend build

FROM oven/bun:1-alpine AS runtime

WORKDIR /app/frontend

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000

COPY --from=builder /app/frontend ./

EXPOSE 3000

CMD ["bun", "run", "start"]
