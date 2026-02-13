FROM ethereum/client-go:v1.13.15

WORKDIR /geth

COPY signer.key /geth/signer.key
COPY user.key /geth/user.key
COPY password.txt /geth/password.txt
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod 600 /geth/signer.key /geth/user.key /geth/password.txt \
    && chmod +x /usr/local/bin/entrypoint.sh

VOLUME ["/data"]

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
