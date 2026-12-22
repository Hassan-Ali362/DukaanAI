FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && touch .env && chown -R node:node /app
ENV PORT=8080
USER node
ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "start"]
