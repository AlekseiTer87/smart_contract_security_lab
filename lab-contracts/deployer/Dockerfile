FROM node:20-alpine

WORKDIR /app

COPY deployer/package.json /app/package.json
RUN npm install --omit=dev

COPY deployer/deploy.js /app/deploy.js
COPY deployer/deploy-core.js /app/deploy-core.js
COPY deployer/deploy-token-mint.js /app/deploy-token-mint.js
COPY deployer/deploy-reentrancy.js /app/deploy-reentrancy.js
COPY deployer/deploy-lucky-six.js /app/deploy-lucky-six.js
COPY deployer/deploy-truncation-vault.js /app/deploy-truncation-vault.js
COPY deployer/deploy-lab-usd.js /app/deploy-lab-usd.js
COPY deployer/deploy-price-oracle.js /app/deploy-price-oracle.js
COPY deployer/deploy-token-swap.js /app/deploy-token-swap.js
COPY deployer/deploy-partner-rewards.js /app/deploy-partner-rewards.js
COPY contracts /app/contracts

ENV NODE_ENV=production

CMD ["node", "/app/deploy.js"]
