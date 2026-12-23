FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src && echo 'fn main(){}' >src/main.rs && cargo build --locked && rm src/main.rs
COPY src src
RUN touch src/main.rs && cargo build --locked && strip target/debug/sever
FROM debian:bookworm-slim
COPY --from=build /app/target/debug/sever /usr/local/bin/
USER 65532
CMD ["sever"]
