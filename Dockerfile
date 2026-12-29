FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4 AS runtime

FROM runtime AS build
WORKDIR /build
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile --ignore-scripts
COPY src-tauri/tauri.conf.json src-tauri/
COPY src/shed.svg src/
COPY sync/ sync/
ARG SHED_VERSION=local
RUN bun -e 'const v = process.env.SHED_VERSION; if (v !== "local" && !/^[0-9]+[.][0-9]+[.][0-9]+$/.test(v)) throw Error("Invalid Shed version"); await Bun.write("sync/release.ts", "export const BUILD: string = " + JSON.stringify(v) + ";")'
RUN bun build sync/server.ts --target=bun --outfile=server.js && bun server.js --version

FROM runtime
WORKDIR /app
RUN mkdir /data /backup && chown bun:bun /data /backup && chmod 700 /data /backup
COPY --from=build /build/server.js ./
ENV SHED_DATA=/data SHED_HOST=0.0.0.0 SHED_PORT=4320
USER bun
EXPOSE 4320
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["bun","-e","if (!(await fetch('http://127.0.0.1:4320/v1/version')).ok) process.exit(1)"]
ENTRYPOINT ["/bin/sh", "-ec", "if [ -f /run/secrets/owner ]; then SHED_OWNER_KEY=\"$(cat /run/secrets/owner)\"; fi; : \"${SHED_OWNER_KEY:?Set SHED_OWNER_KEY at runtime or mount /run/secrets/owner}\"; export SHED_OWNER_KEY; exec bun server.js"]
