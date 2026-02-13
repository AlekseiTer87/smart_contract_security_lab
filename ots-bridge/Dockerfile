FROM node:20-alpine

WORKDIR /app

COPY package.json /app/package.json
RUN npm install --omit=dev

COPY server.js /app/server.js

ENV NODE_ENV=production
EXPOSE 8547

CMD ["npm", "start"]
