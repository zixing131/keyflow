import { runKeyFlowTests } from "./core-tests.js";

let passed = 0;
let failed = 0;

const assert = {
    equal(a, b, msg) {
        if (a === b) {
            passed += 1;
            console.log("ok ", msg);
        } else {
            failed += 1;
            console.error("FAIL", msg, a, "!==", b);
        }
    },
    ok(v, msg) {
        if (v) {
            passed += 1;
            console.log("ok ", msg);
        } else {
            failed += 1;
            console.error("FAIL", msg);
        }
    },
};

runKeyFlowTests(assert);
console.log(failed ? `FAILED ${failed}/${passed + failed}` : `ALL PASSED ${passed}`);
if (failed) process.exit(1);
