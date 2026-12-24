"use client";
import { apiRoot } from "@/lib/wikiMode";
// Shared, cached loaders for wiki pages so moving between pages doesn't refetch.

const cache = new Map<string, Promise<any>>();
export const forget = (path: string) => cache.delete(`${apiRoot()}|${path}`);




/** Ship portraits shipped with the dashboard, keyed by a squashed name. */
const PORTRAITS =
  "12Apostolov Adventure Anson AxelThorsen Azov Balloon Bellona Black-Wind BlackPrince BonhommeRichard BuenViento Constitution DeZevenProvincien Deadfish Devourer Diana Eagle Essex FairAmerican Falmouth Firestorm FlyingCloud Friede FriedrichWilhelm GeorgyPobedonosec GoldenApostle Horizon Huracan Iberia Ingermanland Kobukson KweeSong La-Creole La-Salamandre LaCouronne LaRoyale LaSirene Le-Cerf LeRequin LeSaintLouis Mercury Montanes Mordaunt Neptuno Octopus Phoenix Pickle Polacca Poltava PrinsWillem QingLong RedArrow Redoutable Rota Russia SanJuanNepomuceno SanLeandro SanMartin Sans-Pareil SantisimaTrinidad Savannah Shen Shunsen Southampton Sovereign Sparrow StPavel Surprise ThreeHierarchs TieLong Vasa Victory".split(
    " ",
  );
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const portraitBy = new Map(PORTRAITS.map((p) => [squash(p), `/wosb/ships/m${p}.png`]));
portraitBy.set("redoubtable", "/wosb/ships/mRedoutable.png");




