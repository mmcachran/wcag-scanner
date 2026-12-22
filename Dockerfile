FROM node:22-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev \
    && npx playwright install --with-deps chromium \
    && npm cache clean --force

COPY scan.mjs ./
RUN chmod +x /app/scan.mjs

USER node

ENTRYPOINT ["node", "/app/scan.mjs"]
CMD ["--help"]
