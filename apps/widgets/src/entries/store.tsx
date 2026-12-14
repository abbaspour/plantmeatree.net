import { mount, StoreApp } from "../shared/StoreApp.js";
import { StoreView, type StoreData } from "../views/Store.js";

mount(<StoreApp<StoreData> name="plantmeatree" render={(host, data) => <StoreView host={host} data={data} />} />);
