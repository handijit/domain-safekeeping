// Every sentence a user reads, in Turkish, in one place. A program passes `texts` to replace any
// of them (its own words: "Lastik oteli", "Cihaz rafı"); `{name}` marks a value filled in.

const SAFEKEEPING_TEXTS = {
  items: {
    notFound:
      "Emanet bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    typeUnknown: "Bu emanet türü tanınmıyor.",
    warehouseMissing: "Depo bulunamadı ya da emanet için kullanılamıyor.",
    warehousePassive: "{name} deposu pasif; önce depoyu etkinleştirin.",
    accountMissing: "Emanetin sahibinin hesabı bulunamadı; silinmiş olabilir.",
    version: "Kaydın sürümü eksik; kaydı yeniden açıp kaydedin.",
    descriptionLong: "Açıklama en çok {max} karakter olabilir.",
    noteLong: "Not en çok {max} karakter olabilir.",
    pieces: "Adet 1 ile {max} arasında bir tam sayı olmalı.",
    refInvalid:
      "Bağlı kayıt geçersiz: türü ve kimliği birlikte verilmeli (ör. workorder.work_order).",
    closed: "Bu emanet {status}; değiştirilemez.",
    tireRequired: "Lastik takımı için lastik bilgilerini girin.",
    tireNotAllowed: "Lastik bilgileri yalnız lastik takımında tutulur.",
    atInvalid: "Tarih ve saat geçersiz.",
    atFuture: "İleri bir tarih girilemez.",
    atBeforeLast:
      "Bu işlemin zamanı emanetin son hareketinden ({last}) önce olamaz.",
    plannedInvalid: "Planlanan çıkış günü geçersiz.",
    sameAsset:
      "Bunun rafta zaten bir emaneti var ({labels}). Yine de yeni kayıt açılsın mı?",
  },
  tire: {
    sizeRequired: "Lastik ebadını yazın (ör. 205/55 R16).",
    sizeLong: "Lastik ebadı en çok {max} karakter olabilir.",
    brandLong: "Marka en çok {max} karakter olabilir.",
    seasonUnknown: "Takım türü yazlık, kışlık ya da dört mevsim olmalı.",
    weekFormat:
      "Üretim haftası DOT işaretindeki dört rakamdır (haftanın iki, yılın iki rakamı; ör. 2324).",
    weekRange: "Üretim haftası 01 ile 53 arasında olmalı.",
    weekFuture: "Üretim yılı bugünden sonra olamaz.",
    tread: "Diş derinliği 0 ile 30 mm arasında olmalı.",
    loadIndexLong: "Yük endeksi en çok {max} karakter olabilir.",
  },
  labels: {
    empty: "Emanet etiketini okutun ya da yazın.",
    long: "Etiket kodu en çok {max} karakter olabilir.",
    characters:
      "Etiket kodunda yalnız harf (Türkçe karakter olmadan), rakam ve işaret olabilir; boşluk olamaz.",
    taken: "{code} etiketi başka bir emanette kullanılıyor.",
    unknown: "{code} etiketli emanet bulunamadı.",
    otherWarehouse: "{code} etiketli emanet bu depoda değil.",
    mismatch:
      "Yanlış etiket: okutulan {scanned}, bu emanetin etiketi {expected}. Teslim tamamlanmadı.",
    mismatchOther:
      "Yanlış emanet: okutulan {scanned} başka bir emanetin etiketi; bu emanetin etiketi {expected}. Teslim tamamlanmadı.",
    mismatchEmpty: "Teslim için emanetin etiketini okutun.",
    mismatchJob:
      "Yanlış etiket: okutulan {scanned} bu işin emanetlerinden değil (bu işin emanetleri: {expected}). Teslim tamamlanmadı.",
    prefix:
      "Etiket öneki en çok {max} karakter olabilir; yalnız harf, rakam ve işaret.",
    width: "Etiket numarasının hane sayısı 1 ile 12 arasında olmalı.",
  },
  bins: {
    scanEmpty: "Raf gözünün etiketini okutun.",
    unknown: "{code} kodlu raf gözü bu depoda bulunamadı.",
    notFound: "Raf gözü bulunamadı; silinmiş olabilir.",
    otherWarehouse: "Raf gözü emanetin deposunda değil.",
    notLeaf: "{code} bir raf ya da bölüm; içindeki gözlerden birini okutun.",
    passive: "{code} gözü pasif; önce gözü etkinleştirin.",
    occupied: "{code} gözünde başka bir emanet var ({occupant}).",
    same: "Emanet zaten {code} gözünde.",
    withinMissing: "Seçilen raf bu depoda bulunamadı.",
    zoneLong: "Bölge adı en çok {max} karakter olabilir.",
    inUse:
      "Bu konumda teslim edilmemiş {count} emanet var; önce emanetleri başka göze taşıyın.",
    warehouseInUse:
      "Bu depoda teslim edilmemiş {count} emanet var; önce emanetleri teslim edin ya da taşıyın.",
  },
  custody: {
    notStored: "Emanet bir gözde değil; önce rafa yerleştirin.",
    reasonRequired: "Nedenini yazın.",
    reasonLong: "Neden en çok {max} karakter olabilir.",
    handedToLong: "Teslim alan kişinin adı en çok {max} karakter olabilir.",
    overrideOrScan:
      "Teslim için etiketi okutun ya da etiket yoksa nedenini yazarak onaylayın; ikisi birden olmaz.",
    alreadyClosed: "Bu emanet {status}.",
    jobNothingOpen: "Bu işte teslim edilecek emanet yok.",
    notReleased: "Bu emanet teslim edilmemiş; geri alınacak bir teslim yok.",
    releaseUndone: "Teslim geri alındı",
    swapSame: "Yerini değiştirmek için iki ayrı emanet seçin.",
  },
  notices: {
    channelUnknown: "Bildirim kanalı tanınmıyor.",
    bodyRequired: "Bildirimin metnini yazın.",
    bodyLong: "Bildirim metni en çok {max} karakter olabilir.",
    recipientLong: "Alıcı en çok {max} karakter olabilir.",
    recipientPhone:
      "Alıcının telefon numarası geçersiz; Türkiye numarası yazın (ör. 0532 123 45 67).",
    recipientEmail: "Alıcının e-posta adresi geçersiz.",
    stepInvalid:
      "Bildirim adımı geçersiz: bekleme günü 1 ile {max} arasında, başlangıç günü bir tarih olmalı.",
    stepTaken:
      "Bu emanetin {days}. gün bildirimi bu bekleme için zaten kaydedilmiş.",
  },
  periods: {
    notFound: "Saklama dönemi bulunamadı; silinmiş olabilir.",
    dateInvalid: "Tarih geçersiz.",
    order: "Dönemin bitişi başlangıcından önce olamaz.",
    overlap: "Bu dönem emanetin {startsOn} – {endsOn} dönemiyle çakışıyor.",
    seasonLong: "Sezon adı en çok {max} karakter olabilir.",
    otherItem: "Saklama dönemi başka bir emanete ait.",
    version: "Dönemin kayıtlı sürümü eksik; dönemi yeniden açıp kaydedin.",
  },
  queries: {
    cursor: "Liste sayfası geçersiz; listeyi yeniden açın.",
    days: "Gün sayısı 0 ile {max} arasında bir tam sayı olmalı.",
    interval: "Bildirim aralığı 1 ile {max} gün arasında olmalı.",
    limit: "Satır sayısı 1 ile {max} arasında olmalı.",
    statusUnknown: "Emanet durumu tanınmıyor.",
    steps:
      "Bildirim adımları 1 ile {max} gün arasında, küçükten büyüğe ve tekrarsız olmalı (en çok 10 adım).",
    stepsWithInterval:
      "Bildirim aralığı ile bildirim adımları birlikte verilemez; birini seçin.",
    zoneRules: "Göz önerisi kuralları geçersiz.",
    range:
      "Rapor aralığı geçersiz: bitiş başlangıçtan önce olamaz, en çok {max} gün.",
    pickMany: "Hazırlık listesine en çok {max} emanet girebilir.",
  },
  jobs: {
    open: "Bu işte teslim edilmemiş {count} emanet var ({labels}); önce emanetleri teslim edin.",
  },
  contacts: {
    inUse: "Bu kişinin teslim edilmemiş {count} emaneti var.",
  },
  statuses: {
    received: "kabul edildi",
    stored: "rafta",
    out: "raf dışında",
    released: "teslim edildi",
    cancelled: "iptal edildi",
  },
  print: {
    intakeTitle: "EMANET FİŞİ",
    releaseTitle: "TESLİM FİŞİ",
    pickTitle: "HAZIRLIK LİSTESİ",
    intakeName: "Emanet fişi",
    intakeRollName: "Emanet fişi (80 mm)",
    releaseName: "Teslim fişi",
    releaseRollName: "Teslim fişi (80 mm)",
    pickName: "Hazırlık listesi",
    pickRollName: "Hazırlık listesi (80 mm)",
    itemLabelName: "Emanet etiketi (60 × 40 mm)",
    itemLabelLargeName: "Emanet etiketi (100 × 50 mm)",
    binLabelName: "Raf gözü etiketi (60 × 40 mm)",
    label: "Etiket",
    owner: "Sahibi",
    received: "Kabul",
    pieces: "Adet",
    bin: "Raf gözü",
    goods: "Emanet",
    tire: "Lastik",
    brand: "Marka",
    season: "Takım",
    week: "Üretim haftası",
    tread: "Diş derinliği",
    rim: "Jant",
    withRim: "Jantlı",
    withoutRim: "Jantsız",
    loadIndex: "Yük endeksi",
    period: "Saklama dönemi",
    plannedOut: "Planlanan çıkış",
    note: "Not",
    footer: "Teslimde bu fiş ve etiket istenir.",
    seasonSummer: "Yazlık",
    seasonWinter: "Kışlık",
    seasonAll: "Dört mevsim",
    released: "Teslim",
    handedTo: "Teslim alan",
    verification: "Doğrulama",
    verifiedScan: "Etiket okutuldu",
    verifiedOverride: "Etiketsiz teslim",
    releaseFooter: "Emanetimi eksiksiz teslim aldım.",
    deliverer: "Teslim eden",
    receiver: "Teslim alan",
    pickCount: "Emanet sayısı",
    noBin: "rafta değil",
  },
};

/** The sentences, group by group. */
type SafekeepingTexts = {
  readonly [Group in keyof typeof SAFEKEEPING_TEXTS]: {
    readonly [Key in keyof (typeof SAFEKEEPING_TEXTS)[Group]]: string;
  };
};

/** Any of the sentences replaced, group by group. */
type SafekeepingTextOverrides = {
  readonly [Group in keyof SafekeepingTexts]?: Partial<SafekeepingTexts[Group]>;
};

/** The sentences with a program's replacements over them. */
const mergeSafekeepingTexts = (
  overrides: SafekeepingTextOverrides = {}
): SafekeepingTexts => {
  const merged: Record<string, Record<string, string>> = {};
  for (const [group, sentences] of Object.entries(SAFEKEEPING_TEXTS))
    merged[group] = {
      ...sentences,
      ...(overrides[group as keyof SafekeepingTexts] as Record<string, string>),
    };
  return merged as SafekeepingTexts;
};

/** A sentence with its `{name}` marks filled in; a mark without a value stays as it is. */
const fillText = (
  text: string,
  values: Readonly<Record<string, string | number>> = {}
): string =>
  text.replace(/\{(\w+)\}/g, (mark, name: string) =>
    name in values ? String(values[name]) : mark
  );

export { fillText, mergeSafekeepingTexts, SAFEKEEPING_TEXTS };
export type { SafekeepingTextOverrides, SafekeepingTexts };
