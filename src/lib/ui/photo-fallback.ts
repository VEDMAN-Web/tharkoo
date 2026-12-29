/** H28.2: the Tharkoo picture shown wherever an ad photo is missing or does not load. */
export const AD_PHOTO_PLACEHOLDER = "/brand/placeholders/ad-photo.webp";

/**
 * Runs before anything else on the page, so a photo that fails while the page is still loading is caught too.
 * Only ad photos and videos are swapped (the listings folder, /uploads/ and photos waiting for approval), not profile photos: those go back to the letter. The admin is left alone: there a photo that does
 * not load must look broken, because a person decides on the ad from it. The load listener takes the marks off again when
 * a gallery reuses the same element for a photo that works.
 */
export const PHOTO_FALLBACK_SCRIPT = `(function(){var P=${JSON.stringify(AD_PHOTO_PLACEHOLDER)},M="data-photo-fallback";if(location.pathname.indexOf("/admin")===0)return;function ad(s){try{s=decodeURIComponent(s)}catch(x){}return /\\/listings\\/|\\/uploads\\/|\\/api\\/media\\/held\\//.test(s||"")}document.addEventListener("error",function(e){var i=e.target,n=i&&i.tagName;if(n==="SOURCE"&&i.parentNode&&i.parentNode.tagName==="VIDEO")i=i.parentNode;if(i&&i.tagName==="VIDEO"){if(ad(i.poster)||!i.poster)i.poster=P;return}if(n!=="IMG"||i.className==="tk-avatar-img"||!ad(i.currentSrc||i.src))return;e.stopImmediatePropagation();i.setAttribute(M,"");i.removeAttribute("srcset");i.removeAttribute("sizes");i.style.objectFit="cover";i.src=P},true);document.addEventListener("load",function(e){var i=e.target;if(i&&i.tagName==="IMG"&&i.hasAttribute(M)&&(i.currentSrc||i.src).indexOf(P)<0){i.removeAttribute(M);i.style.objectFit=""}},true)})();`;
