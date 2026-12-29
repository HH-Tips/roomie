#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|arg| arg == roomie_lib::acp::MCP_SCREEN_SERVER_FLAG) {
        roomie_lib::acp::screen_mcp::run_stdio_mcp_server();
        return;
    }
    if std::env::args().any(|arg| arg == roomie_lib::acp::MCP_SKILLS_SERVER_FLAG) {
        roomie_lib::acp::skills_mcp::run_stdio_mcp_server();
        return;
    }
    if std::env::args().any(|arg| arg == roomie_lib::acp::MCP_ORCHESTRATOR_SERVER_FLAG) {
        roomie_lib::acp::orchestrator_mcp::run_stdio_mcp_server();
        return;
    }
    roomie_lib::platform::prepare_process_environment();
    roomie_lib::run();
}
