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
COPY deployer/deploy-tx-origin-auth.js /app/deploy-tx-origin-auth.js
COPY deployer/deploy-tx-origin-attack.js /app/deploy-tx-origin-attack.js
COPY deployer/deploy-unsafe-delegatecall-wallet.js /app/deploy-unsafe-delegatecall-wallet.js
COPY deployer/deploy-delegatecall-payload.js /app/deploy-delegatecall-payload.js
COPY contracts /app/contracts

ENV NODE_ENV=production

CMD ["node", "/app/deploy.js"]
