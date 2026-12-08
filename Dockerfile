FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/marketing/package.json ./apps/marketing/package.json
RUN npm ci

FROM dependencies AS build
COPY . .
ARG NEXT_PUBLIC_WEBSITE_URL=https://codifika.net
ENV NEXT_PUBLIC_WEBSITE_URL=$NEXT_PUBLIC_WEBSITE_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    MARKETING_ORIGIN=https://marketing.codifika.net \
    MARKETING_LOCAL_MODE=false \
    MARKETING_SEND_ENABLED=false \
    MARKETING_DATA_DIR=/var/lib/codifika-marketing/auth \
    CODIFIKA_DATA_DIR=/var/lib/codifika-marketing/business
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/apps/marketing ./apps/marketing
RUN mkdir -p /var/lib/codifika-marketing/auth /var/lib/codifika-marketing/business \
    && chown -R node:node /var/lib/codifika-marketing \
    && chmod 700 /var/lib/codifika-marketing/auth /var/lib/codifika-marketing/business
USER node
EXPOSE 3004
CMD ["npm", "run", "start", "--", "--hostname", "0.0.0.0"]
