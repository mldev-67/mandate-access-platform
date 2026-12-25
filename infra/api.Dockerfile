FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src && echo 'fn main(){}' >src/main.rs && cargo build --release --locked && rm src/main.rs
COPY src src
RUN touch src/main.rs && cargo build --release --locked && strip target/release/sever
FROM debian:bookworm-slim
COPY --from=build /app/target/release/sever /usr/local/bin/
USER 65532
CMD ["sever"]
