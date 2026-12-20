const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateToken } = require("../src/edge-gec.cjs");
test("Edge client protocol matches upstream v2 reference vectors", () => {
  for (const [time, expected] of [
    [0, "52BC7A17B50DFEC9-28C4394775C8751CD2F6859C030C06DB1489ACAB3B3A7651831FC26895177ED6"],
    [1700000000, "2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2"],
    [1700000100, "0919602B5750900A-EC9DD394F23CB5635CF62A0E8E24136DCD32B26D10C543B10082E482D7516397"],
    [1796349600, "528B348040F2AF91-9B831589448ADCD51F3B36D5161333E022D78531345F375A53E11CB0A651B6FE"],
  ]) assert.equal(generateToken(time), expected);
  assert.equal(generateToken(1700000100), generateToken(1700000399));
});
