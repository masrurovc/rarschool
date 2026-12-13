// Yagona o‘zbekcha yorliqlar (server eksportlari va frontend uchun umumiy).
// Kelajakda boshqa til qo‘shish uchun shu fayl tilga qarab almashtiriladi.
export const WEEKDAYS_SHORT = ['', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'] as const
export const WEEKDAYS_LONG = ['', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'] as const

export const GROUP_STATUS: Record<string, string> = {
  active: 'Faol', full: 'To‘ldirilgan', frozen: 'Muzlatilgan', completed: 'Yakunlangan', archived: 'Arxivlangan'
}
export const STUDENT_STATUS: Record<string, string> = {
  active: 'Faol', unassigned: 'Biriktirilmagan', completed: 'Kursni tugatgan', archived: 'Arxivda'
}
export const ATT_STATUS: Record<string, string> = {
  present: 'Keldi', late: 'Kechikdi', absent: 'Kelmadi', excused: 'Sababli'
}
export const PAY_STATUS: Record<string, string> = {
  paid: 'To‘langan', partial: 'Chala to‘lov', unpaid: 'To‘lov qilinmagan', frozen: 'Muzlatilgan', none: 'Guruhsiz'
}
export const METHODS: Record<string, string> = { cash: 'Naqd', click: 'Click', bank: 'Bank o‘tkazmasi' }
export const EXPENSE_CATEGORIES: Record<string, string> = {
  rent: 'Ijara', utilities: 'Kommunal to‘lovlar', salary: 'Oylik maosh', equipment: 'Jihozlar', other: 'Boshqa xarajatlar'
}
export const MONTHS = ['', 'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr']
