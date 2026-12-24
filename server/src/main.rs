mod game;
mod nade;
mod net;
mod protocol;
#[cfg(test)]
mod tests;
mod world;
#[tokio::main(worker_threads = 2)]
async fn main() {
    net::run().await;
}
