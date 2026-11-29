/**
 * H23.1 (Vedant, 29 Nov 2026): the 100 largest Indian cities are open to Google in every category, with a written guide,
 * even before a real ad is posted there. Other cities still need a real ad (H18.2). Ordered by population.
 */
export const TOP_CITIES: readonly string[] = [
  "mumbai", "delhi", "bengaluru", "hyderabad", "ahmedabad", "chennai", "kolkata", "surat", "pune", "jaipur",
  "lucknow", "kanpur", "nagpur", "indore", "thane", "bhopal", "visakhapatnam", "pimpri-chinchwad", "patna", "vadodara",
  "ghaziabad", "ludhiana", "agra", "nashik", "faridabad", "meerut", "rajkot", "kalyan-dombivli", "vasai-virar", "varanasi",
  "srinagar", "chhatrapati-sambhajinagar", "dhanbad", "amritsar", "navi-mumbai", "prayagraj", "ranchi", "howrah", "coimbatore", "jabalpur",
  "gwalior", "vijayawada", "jodhpur", "madurai", "raipur", "kota", "guwahati", "chandigarh", "solapur", "hubli-dharwad",
  "bareilly", "moradabad", "mysuru", "gurgaon", "aligarh", "jalandhar", "tiruchirappalli", "bhubaneswar", "salem", "mira-bhayandar",
  "thiruvananthapuram", "bhiwandi", "saharanpur", "gorakhpur", "guntur", "bikaner", "amravati", "noida", "jamshedpur", "bhilai",
  "cuttack", "firozabad", "kochi", "nellore", "bhavnagar", "dehradun", "durgapur", "asansol", "rourkela", "nanded",
  "kolhapur", "ajmer", "kalaburagi", "jamnagar", "ujjain", "siliguri", "jhansi", "ulhasnagar", "jammu", "sangli",
  "mangaluru", "erode", "belgaum", "tirunelveli", "gaya", "udaipur", "kozhikode", "akola", "kurnool", "puducherry",
];

const TOP = new Set(TOP_CITIES);

export function isTopCity(slug: string | null | undefined): boolean {
  return Boolean(slug && TOP.has(slug));
}

/** A short, true line about the biggest cities, so each guide reads as written for that city. */
export const CITY_NOTES: Readonly<Record<string, string>> = {
  mumbai: "Mumbai moves fast, from the sea face at Marine Drive to the suburbs along the Western and Central lines",
  delhi: "Delhi spreads from the old lanes of Chandni Chowk to the busy markets of South Delhi",
  "new-delhi": "New Delhi brings together Connaught Place, the embassies of Chanakyapuri and green stretches like Lodhi Garden",
  bengaluru: "Bengaluru is India's tech hub, with a young crowd around Koramangala, Indiranagar and Whitefield",
  hyderabad: "Hyderabad mixes the old city around Charminar with the offices of HITEC City and Gachibowli",
  ahmedabad: "Ahmedabad runs along the Sabarmati riverfront, with busy areas like Navrangpura and SG Highway",
  chennai: "Chennai stretches along Marina Beach, with lively neighbourhoods such as T. Nagar, Adyar and OMR",
  kolkata: "Kolkata is known for its addas and cafés, from Park Street to Salt Lake and New Town",
  surat: "Surat is a fast-growing city of diamonds and textiles, with areas like Adajan, Vesu and Piplod",
  pune: "Pune draws students and IT workers to Koregaon Park, Baner, Hinjewadi and Viman Nagar",
  jaipur: "Jaipur, the Pink City, pairs old bazaars with newer areas like Malviya Nagar and Vaishali Nagar",
  lucknow: "Lucknow is famous for its tehzeeb, with Hazratganj and Gomti Nagar at the centre of city life",
  kanpur: "Kanpur is a big industrial city on the Ganga, with markets around Swaroop Nagar and Civil Lines",
  nagpur: "Nagpur, at the centre of India, is known for oranges and areas like Dharampeth and Sitabuldi",
  indore: "Indore, often called India's cleanest city, is busy around Vijay Nagar and the Sarafa food street",
  thane: "Thane sits next to Mumbai, with lakes and fast-growing areas like Ghodbunder Road",
  bhopal: "Bhopal, the City of Lakes, centres on the Upper Lake, New Market and MP Nagar",
  visakhapatnam: "Visakhapatnam is a port city with long beaches along RK Beach Road and Rushikonda",
  patna: "Patna lies on the Ganga, with Boring Road, Kankarbagh and Fraser Road among its busiest areas",
  vadodara: "Vadodara, the cultural capital of Gujarat, is lively around Alkapuri and Sayajigunj",
  ghaziabad: "Ghaziabad is part of the Delhi NCR, with large residential areas like Indirapuram and Raj Nagar",
  ludhiana: "Ludhiana is Punjab's biggest city, with busy markets around Sarabha Nagar and Ferozepur Road",
  agra: "Agra is home to the Taj Mahal, with city life around Sadar Bazaar and Sanjay Place",
  nashik: "Nashik is known for its vineyards and the Godavari ghats, with areas like College Road and Gangapur Road",
  faridabad: "Faridabad is a large NCR city with sectors spread along the Delhi-Mathura road",
  chandigarh: "Chandigarh is a planned city of sectors, gardens and Sukhna Lake",
  gurgaon: "Gurgaon is a corporate hub of the NCR, busy around Cyber City, Golf Course Road and Sohna Road",
  noida: "Noida is a planned NCR city with offices and housing spread across its many sectors",
  kochi: "Kochi is Kerala's port city, from Fort Kochi to the malls and offices of Edappally and Kakkanad",
  coimbatore: "Coimbatore is a busy textile and engineering city near the Western Ghats, with RS Puram and Gandhipuram at its heart",
  guwahati: "Guwahati is the gateway to the Northeast, spread along the Brahmaputra with areas like Dispur and Paltan Bazaar",
  bhubaneswar: "Bhubaneswar, the Temple City, is home to students and IT workers around Patia and Saheed Nagar",
  thiruvananthapuram: "Thiruvananthapuram is Kerala's capital, with life around Kowdiar, Pattom and the Technopark area",
  mysuru: "Mysuru is known for its palace and Dasara, with a calm pace around Gokulam and Saraswathipuram",
  dehradun: "Dehradun sits in the Doon valley below Mussoorie, with Rajpur Road at the centre of city life",
  amritsar: "Amritsar is home to the Golden Temple, with busy markets around Lawrence Road and Ranjit Avenue",
  varanasi: "Varanasi is one of the world's oldest cities, set along the ghats of the Ganga",
  ranchi: "Ranchi, the capital of Jharkhand, is known for its waterfalls and areas like Lalpur and Harmu",
  raipur: "Raipur is the capital of Chhattisgarh, with busy areas around Pandri, Shankar Nagar and Telibandha",
  jodhpur: "Jodhpur, the Blue City, lies below Mehrangarh Fort with lively markets around Sardar Market",
  udaipur: "Udaipur, the City of Lakes, is built around Lake Pichola and Fateh Sagar",
  madurai: "Madurai grew around the Meenakshi Amman Temple and stays busy well into the night",
  vijayawada: "Vijayawada sits on the Krishna river, with busy areas such as Benz Circle and Governorpet",
  jammu: "Jammu, the City of Temples, is the winter capital, with Gandhi Nagar and Raghunath Bazaar at its centre",
  srinagar: "Srinagar is known for Dal Lake, houseboats and the markets of Lal Chowk",
};
