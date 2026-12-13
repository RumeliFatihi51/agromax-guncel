import assert from "node:assert/strict";
import test from "node:test";
import type { SqlClient } from "../db/store";
import { readPilotReadiness } from "./pilot-readiness-store";
import { fixture,revision } from "./water-pilot-fixture";
import { addDays } from "./water-pilot";

const study=fixture();
const geometry="c".repeat(64);
const scope={org:"test-organization",field:"test-field",geometry,season:study.season};
const report="b".repeat(32);
const later=addDays(study.issuedOn,2)+"T11:00:00.654321Z";
const archivedCutoff=study.issuedOn+"T04:00:00.541071Z";
const previous={id:report,cutoff:archivedCutoff,day:study.issuedOn,sowing:study.sowing,geometry:revision,season:scope.season};

function sql(responses:unknown[][]) {
  const calls:{statement:string;values:unknown[]}[]=[];
  const tx={query:async(statement:string,values:unknown[])=>{
    const index=calls.length;
    calls.push({statement,values});
    const rows=responses[index];
    assert.ok(rows,"unexpected query");
    return {rows};
  }} as unknown as SqlClient;
  return {calls,tx};
}

test("uses the archived report cutoff and old geometry after a redraw, queries only visible dataset versions",async()=>{
  const after=study.source("irrigation","date,gross_mm\n"+addDays(study.issuedOn,-1)+",25",study.issuedOn,later);
  const {calls,tx}=sql([[previous], [...study.input.sources,after]]);
  const result=await readPilotReadiness(tx,scope,later,report);
  assert.equal(result.reportId,report);
  assert.equal(result.cutoff,archivedCutoff);
  assert.equal(result.currentGeometry,false);
  assert.equal(result.geometry,revision);
  assert.equal(result.agreement.totals.review,0);
  assert.equal(result.asOf,study.issuedOn);
  assert.equal(result.balance.latestDay,study.issuedOn);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0]?.values,[scope.org,scope.field,report]);
  assert.match(calls[0]!.statement,/org_id=\$1 and field_id=\$2 and id=\$3/);
  assert.match(calls[0]!.statement,/and not synthetic/);
  assert.deepEqual(calls[1]?.values,[scope.org,scope.field,revision,scope.season,archivedCutoff]);
  assert.match(calls[1]!.statement,/created_at<=\$5::timestamptz/);
  assert.match(calls[1]!.statement,/published_at.*\$5/);
});

test("uses the requested current boundary, faithfully reports bounds and keeps the date even with no source",async()=>{
  const {calls,tx}=sql([[],[]]);
  const result=await readPilotReadiness(tx,scope,later);
  assert.equal(result.reportId,null);
  assert.equal(result.cutoff,later);
  assert.equal(result.currentGeometry,true);
  assert.equal(result.geometry,scope.geometry);
  assert.equal(result.balance.latestDay,null);
  assert.equal(result.nextSource,"soil");
  assert.equal(result.agreement.status,"no_overlap");
  assert.equal(calls.length,2);
  assert.ok(calls.every(call=>call.values[2]===geometry&&call.values[4]===later));
});

test("refuses unknown or wrong-season report IDs before any private source query",async()=>{
  const unknown=sql([[]]);
  await assert.rejects(readPilotReadiness(unknown.tx,scope,later,report),{code:"READINESS_ARCHIVE_NOT_FOUND"});
  assert.equal(unknown.calls.length,1);
  const wrongSeason=sql([[{...previous,season:scope.season-1}]]);
  await assert.rejects(readPilotReadiness(wrongSeason.tx,scope,later,report),{code:"READINESS_ARCHIVE_SEASON"});
  assert.equal(wrongSeason.calls.length,1);
});
