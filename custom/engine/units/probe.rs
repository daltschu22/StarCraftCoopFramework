// Offline only. The PowerShell runner verifies the exact x64 image first.
use samase_scarf::{Analysis, scarf};
mod coverage;

fn main() {
    let path = std::env::args_os().nth(1).expect("Expected x64 executable");
    let file = scarf::parse_x86_64(&path).expect("Expected PE32+");
    let ctx = &scarf::OperandContext::new();
    let mut a = Analysis::<scarf::ExecutionStateX86_64<'_>>::new(&file, ctx);
    for line in coverage::measure(&mut a) {
        println!("SCMOD_UNITS disk {line}");
    }
}
