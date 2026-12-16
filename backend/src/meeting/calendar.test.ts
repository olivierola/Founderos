// L'agenda (iCalendar Google / Outlook) et la signature des webhooks d'Attendee.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { externalAttendees, meetingsBetween, occurrences, parseIcs, zonedToUtc } from "./calendar.ts";
import { meetingLinkIn } from "./settings.ts";
import { attendeeState, canonicalJson, verifyAttendeeSignature } from "./transport/attendee.ts";
import { zoomWebUrl } from "./transport/browser/platforms.ts";

const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:hebdo@google.com",
  "DTSTART;TZID=Europe/Paris:20261005T100000",
  "DTEND;TZID=Europe/Paris:20261005T103000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,TH",
  "EXDATE;TZID=Europe/Paris:20261130T100000",
  "SUMMARY:Point d'équipe avec Léa",
  "DESCRIPTION:Rejoindre : https://meet.google.com/abc-defg-hij\\nOrdre du jour\\, budget",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:hebdo@google.com",
  "RECURRENCE-ID;TZID=Europe/Paris:20261126T100000",
  "DTSTART;TZID=Europe/Paris:20261126T150000",
  "SUMMARY:Point d'équipe (déplacé)",
  "LOCATION:https://meet.google.com/abc-defg-hij",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:outlook-1",
  "DTSTART;TZID=Romance Standard Time:20261124T140000",
  "SUMMARY:Revue client",
  "X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:annule",
  "DTSTART:20261124T150000Z",
  "STATUS:CANCELLED",
  "SUMMARY:Annulée",
  "LOCATION:https://zoom.us/j/123",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:journee",
  "DTSTART;VALUE=DATE:20261124",
  "SUMMARY:Séminaire",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:long",
  "DTSTART:20261124T160000Z",
  "SUMMARY:Une très longue description qui continue",
  " sur la ligne suivante",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("l'agenda iCalendar", () => {
  const events = parseIcs(ICS);

  it("lit les événements, les lignes repliées, les échappements", () => {
    assert.equal(events.length, 6);
    const hebdo = events.find((e) => e.uid === "hebdo@google.com" && e.recurrenceId == null)!;
    assert.equal(hebdo.description, "Rejoindre : https://meet.google.com/abc-defg-hij\nOrdre du jour, budget");
    assert.equal(events.find((e) => e.uid === "long")!.summary, "Une très longue description qui continuesur la ligne suivante");
    assert.equal(events.find((e) => e.uid === "journee")!.allDay, true);
  });

  it("les fuseaux IANA et Windows, l'heure d'été et d'hiver", () => {
    // 10 h à Paris : 8 h UTC en octobre (été), 9 h UTC en novembre (hiver).
    assert.equal(zonedToUtc(2026, 10, 5, 10, 0, 0, "Europe/Paris").toISOString(), "2026-10-05T08:00:00.000Z");
    assert.equal(zonedToUtc(2026, 11, 30, 10, 0, 0, "Europe/Paris").toISOString(), "2026-11-30T09:00:00.000Z");
    assert.equal(events.find((e) => e.uid === "outlook-1")!.start.toISOString(), "2026-11-24T13:00:00.000Z");
    assert.equal(zonedToUtc(2026, 1, 1, 12, 0, 0, "Fuseau/Inconnu").toISOString(), "2026-01-01T12:00:00.000Z");
  });

  it("les récurrences restent à 10 h locales après le changement d'heure, sans les exceptions", () => {
    const hebdo = events.find((e) => e.uid === "hebdo@google.com" && e.recurrenceId == null)!;
    const got = occurrences(hebdo, new Date("2026-11-23T00:00:00Z"), new Date("2026-12-04T00:00:00Z")).map((d) => d.toISOString());
    // Lundi 23, jeudi 26, (lundi 30 exclu), jeudi 3 décembre : 9 h UTC = 10 h Paris.
    assert.deepEqual(got, ["2026-11-23T09:00:00.000Z", "2026-11-26T09:00:00.000Z", "2026-12-03T09:00:00.000Z"]);
  });

  it("une série commencée il y a longtemps, COUNT, UNTIL, INTERVAL", () => {
    const base = parseIcs(["BEGIN:VEVENT", "UID:x", "DTSTART:20200106T090000Z", "RRULE:FREQ=WEEKLY;INTERVAL=2", "END:VEVENT"].join("\n"))[0];
    // 28 jours : deux occurrences d'une série « toutes les deux semaines », quel que soit le calage.
    const got = occurrences(base, new Date("2026-11-23T00:00:00Z"), new Date("2026-12-21T00:00:00Z")).map((d) => d.toISOString().slice(0, 10));
    assert.ok(got.every((d) => new Date(d).getUTCDay() === 1), "toujours un lundi");
    assert.equal(got.length, 2);
    assert.equal(new Date(got[1]).getTime() - new Date(got[0]).getTime(), 14 * 86_400_000);
    const counted = parseIcs(["BEGIN:VEVENT", "UID:y", "DTSTART:20261123T090000Z", "RRULE:FREQ=DAILY;COUNT=3", "END:VEVENT"].join("\n"))[0];
    assert.equal(occurrences(counted, new Date("2026-11-20T00:00:00Z"), new Date("2026-12-31T00:00:00Z")).length, 3);
    const until = parseIcs(["BEGIN:VEVENT", "UID:z", "DTSTART:20261123T090000Z", "RRULE:FREQ=DAILY;UNTIL=20261124T235959Z", "END:VEVENT"].join("\n"))[0];
    assert.equal(occurrences(until, new Date("2026-11-20T00:00:00Z"), new Date("2026-12-31T00:00:00Z")).length, 2);
  });

  it("les réunions d'une fenêtre : déplacées, annulées et journées entières à part", () => {
    const list = meetingsBetween(events, new Date("2026-11-24T00:00:00Z"), new Date("2026-11-27T00:00:00Z"));
    assert.deepEqual(list.map((m) => `${m.uid}@${m.start.toISOString()}`), [
      "outlook-1@2026-11-24T13:00:00.000Z",
      "long@2026-11-24T16:00:00.000Z",
      // Le jeudi 26 a été déplacé à 15 h : l'occurrence de 10 h disparaît.
      "hebdo@google.com@2026-11-26T14:00:00.000Z",
    ]);
    assert.equal(meetingLinkIn(list[0].text)?.platform, "teams");
    assert.equal(meetingLinkIn(list[1].text), null);
    assert.match(list[2].title, /déplacé/);
  });
});

describe("les invités d'une réunion", () => {
  it("lit les invités et l'organisateur, sans doublon", () => {
    const [e] = parseIcs([
      "BEGIN:VEVENT", "UID:a", "DTSTART:20261124T090000Z", "SUMMARY:Revue",
      "ORGANIZER;CN=Camille:mailto:Camille@Acme.fr",
      "ATTENDEE;ROLE=REQ-PARTICIPANT;CN=Inès:mailto:ines@acme.fr",
      "ATTENDEE;CN=\"Client, Jo\":mailto:jo@client.com",
      "ATTENDEE:mailto:camille@acme.fr",
      "END:VEVENT",
    ].join("\r\n"));
    assert.deepEqual(e.attendees, ["camille@acme.fr", "ines@acme.fr", "jo@client.com"]);
  });

  it("un externe : ni membre, ni d'un domaine des membres (hors messageries publiques et salles)", () => {
    const members = ["camille@acme.fr", "paul@gmail.com"];
    assert.deepEqual(externalAttendees(["ines@acme.fr", "jo@client.com", "salle-3@resource.calendar.google.com"], members), ["jo@client.com"]);
    // gmail.com n'est pas « la maison » parce qu'un membre y a son adresse.
    assert.deepEqual(externalAttendees(["paul@gmail.com", "inconnu@gmail.com"], members), ["inconnu@gmail.com"]);
    // Sans membre connu, on ne conclut rien.
    assert.deepEqual(externalAttendees(["jo@client.com"], []), []);
  });
});

describe("Attendee", () => {
  it("le JSON canonique et la signature des webhooks", () => {
    const payload = { trigger: "bot.state_change", data: { new_state: "joined_recording", b: [2, { z: 1, a: "é" }] }, bot_id: "bot_1" };
    assert.equal(canonicalJson(payload), "{\"bot_id\":\"bot_1\",\"data\":{\"b\":[2,{\"a\":\"é\",\"z\":1}],\"new_state\":\"joined_recording\"},\"trigger\":\"bot.state_change\"}");
    const secret = Buffer.from("un secret de projet").toString("base64");
    const sig = createHmac("sha256", Buffer.from(secret, "base64")).update(canonicalJson(payload), "utf8").digest("base64");
    assert.ok(verifyAttendeeSignature(payload, sig, secret));
    assert.ok(!verifyAttendeeSignature({ ...payload, bot_id: "autre" }, sig, secret));
    assert.ok(!verifyAttendeeSignature(payload, undefined, secret));
    assert.ok(!verifyAttendeeSignature(payload, sig, ""));
  });

  it("les états du bot", () => {
    assert.equal(attendeeState("joined_recording"), "in_call");
    assert.equal(attendeeState("joined_not_recording"), "in_call");
    assert.equal(attendeeState("waiting_room"), "waiting_room");
    assert.equal(attendeeState("joining"), "joining");
    assert.equal(attendeeState("fatal_error"), "failed");
    assert.equal(attendeeState("ended"), "ended");
    assert.equal(attendeeState("quelque_chose"), null);
  });
});

describe("le bot navigateur", () => {
  it("le lien Zoom → le client web", () => {
    assert.equal(zoomWebUrl("https://us02web.zoom.us/j/81234567890?pwd=abcDEF"), "https://app.zoom.us/wc/join/81234567890?pwd=abcDEF");
    assert.equal(zoomWebUrl("https://zoom.us/j/123"), "https://app.zoom.us/wc/join/123");
    assert.equal(zoomWebUrl("https://zoom.us/autre"), "https://zoom.us/autre");
  });
});
