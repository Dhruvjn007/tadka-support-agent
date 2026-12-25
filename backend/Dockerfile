# The shop API. Built by GitHub Actions; there is no Docker on the development machine.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
# Dish pictures from the repository. On Azure, uploads/ is a file share, so they are copied in at start.
RUN cp -r uploads seed-uploads && mkdir -p private/refund-photos && chown -R node:node /app
USER node
EXPOSE 5000
CMD ["sh", "-c", "cp -rn seed-uploads/. uploads/ 2>/dev/null; exec node server.js"]
