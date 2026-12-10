FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY data/questionnaire.json ./data/questionnaire.json
ENV NODE_ENV=production PORT=3000 DB_FILE=/var/lib/questionnaire/responses.db
RUN mkdir -p /var/lib/questionnaire && chown node:node /var/lib/questionnaire
USER node
VOLUME ["/var/lib/questionnaire"]
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
