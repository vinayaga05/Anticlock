ARG BASE_IMAGE
FROM ${BASE_IMAGE}
USER root
COPY patch.mjs baseline.json /tmp/tn-needs/
RUN node /tmp/tn-needs/patch.mjs && rm -r /tmp/tn-needs
COPY api/ /app/apps/api/
COPY contracts/ /app/packages/contracts/
USER node
