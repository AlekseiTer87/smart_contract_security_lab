ARG SOURCIFY_IMAGE=ghcr.io/ethereum/sourcify/server:latest
FROM ${SOURCIFY_IMAGE}

# The upstream image runs `node dist/server/cli.js` relative to WORKDIR.
# In current builds, compiled artifacts live under services/server/dist.
WORKDIR /home/app/services/server

COPY config/local.js /home/app/services/server/dist/config/local.js
COPY config/sourcify-chains.json /home/app/services/server/dist/sourcify-chains.json
