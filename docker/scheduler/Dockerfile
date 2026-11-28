FROM alpine:3.22
ARG SUPERCRONIC_VERSION=v0.2.51
ARG TARGETARCH
RUN apk add --no-cache bash coreutils docker-cli docker-cli-compose tzdata curl \
 && curl -fsSLo /usr/local/bin/supercronic \
      "https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-${TARGETARCH:-arm64}" \
 && chmod +x /usr/local/bin/supercronic
COPY docker/scheduler/crontab /etc/kaidoki/crontab
CMD ["supercronic", "-passthrough-logs", "/etc/kaidoki/crontab"]
