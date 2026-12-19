#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../ios"
[[ "$RUNNER_ENVIRONMENT" == github-hosted ]]
# Use disposable runner devices, never an existing user's simulator profile.
for family in iPhone iPad; do
  device=$(xcrun simctl list devices available --json | node -e '
    const devices=JSON.parse(require("node:fs").readFileSync(0)).devices;
    const models=Object.keys(devices).filter(k=>k.includes(".iOS-")).sort((a,b)=>b.localeCompare(a,"en",{numeric:true}))
      .flatMap(k=>devices[k]).filter(d=>d.name.startsWith(process.argv[1]));
    const choice=models.find(d=>d.name.includes("Pro"))||models[0];
    if(!choice)throw Error("Missing "+process.argv[1]+" simulator");
    console.error("Testing",choice.name);
    console.log(choice.udid);
  ' "$family")
  xcodebuild test -project LenluDLP.xcodeproj -scheme LenluDLP -configuration Debug \
    -derivedDataPath DerivedData -destination "platform=iOS Simulator,id=$device" \
    -parallel-testing-enabled NO -only-testing:LenluDLPTests -quiet
done
